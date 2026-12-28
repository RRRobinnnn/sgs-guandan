// One price per hand, actual seven-card showdown. Units are 10 points.
#include <algorithm>
#include <array>
#include <random>
#include <cmath>
#include <cassert>
#include <iostream>
#include <vector>
using namespace std;
using Row = array<int,8>;
int straight(int mask){
 if(mask & (1<<14))mask |= 2;
 for(int i=14;i>=5;--i) if(((mask>>(i-4))&31)==31)return i;
 return 0;
}
int high(int cat, int mask,int k, int a=0,int b=0){
 int r=cat<<20,shift=16;
 if(a){r|=a<<shift;shift-=4;}
 if(b){r|=b<<shift;shift-=4;}
 for(int i=14;i>=2&&k;i--)if(mask&(1<<i)){r|=i<<shift;shift-=4;--k;}
 return r;
}
int score(const int* c,int n){
 int count[15]={},suit[4]={},m=0,flush=0;
 for(int i=0;i<n;i++){
  int r=2+c[i]%13,s=c[i]/13;
  count[r]++; m|=1<<r;suit[s]|=1<<r;
 }
 for(int s:suit)if(__builtin_popcount(s)>=5)flush=s;
 if(flush){int st=straight(flush);if(st)return high(8,0,0,st);}
 int trip=0,p=0,q=0;
 for(int r=14;r>1;--r){
  if(count[r]==4)return high(7,m^(1<<r),1,r);
  if(count[r]==3&&!trip)trip=r;
  else if(count[r]>=2){if(!p)p=r;else if(!q)q=r;}
 }
 if(trip&&p)return high(6,0,0,trip,p);
 if(flush)return high(5,flush,5);
 int st=straight(m);if(st)return high(4,0,0,st);
 if(trip)return high(3,m^(1<<trip),2,trip);
 if(q)return high(2,m^(1<<p)^(1<<q),1,p,q);
 if(p)return high(1,m^(1<<p),3,p);
 return high(0,m,5);
}
struct Model{
 mt19937_64 rng;
 double u(){return generate_canonical<double,53>(rng);}
 int pick(int n){return int(u()*n);}
 normal_distribution<double> norm{0,1};
 int n,style;
 bool rotateBB=false;
 double pace;
 int next(const Row& chips,int k){
  do{k=(k+1)%n;}while(!chips[k]);return k;
 }
 double hand(Row& chips,int &button,bool skilled,Row& plays,Row& big){
  int deck[52],cards[8][7]={},who[8],live=0;
  Row put{},in{},value{};
  for(int i=0;i<52;i++)deck[i]=i;
  for(int i=0;i<n;i++)if(chips[i]){who[live++]=i;plays[i]++;}
  assert(live>=2);
  for(int i=0;i<5+2*live;i++)swap(deck[i],deck[i+pick(52-i)]);
  int sb,bb;
  if(rotateBB){
   bb=chips[button]?button:next(chips,button);
   auto prev=[&](int x){do{x=(x+n-1)%n;}while(!chips[x]);return x;};
   sb=prev(bb);button=live==2?sb:prev(sb);
  }else{
   if(!chips[button])button=next(chips,button);
   sb=live==2?button:next(chips,button);bb=next(chips,sb);
  }
  big[bb]++;put[sb]=1;put[bb]=min(2,chips[bb]);
  double quality[8]={};
  for(int i=0;i<live;i++){
   int j=who[i],a=deck[5+2*i],b=deck[6+2*i];
   copy(deck,deck+5,cards[j]);cards[j][5]=a;cards[j][6]=b;
   quality[j]=min(1.,(a%13+b%13)/24.+0.31*(a%13==b%13)+0.06*(a/13==b/13));
  }
  // A random initiator, sometimes the higher of two strength draws.
  int lead=who[pick(live)],alt=who[pick(live)];
  if(quality[alt]>quality[lead]&&u()<.55)lead=alt;
  double v=u();
  const double cutoff[3][4]={{.29,.62,.84,.96},{.51,.83,.96,.995},{.14,.36,.58,.80}};
  auto t=cutoff[style];
  int price=v<t[0]?2:v<t[1]?4:v<t[2]?8:v<t[3]?16:40;
  price=max(2,min(chips[lead],price));
  int entered=0;
  for(int i=0;i<live;i++){
   int j=who[i];
   double q=quality[j]-.54;
   double chance=(style==1?.29:style==2?.59:.43)+.65*q-.053*log2(price/2.)+.13*(j==bb)+.05*(j==sb);
   if(skilled && j==0)chance+=.85*q-.07;
   if(j==lead||put[j]==chips[j]||put[j]>=price||u()<clamp(chance,.035,.98)){
    in[j]=1;put[j]=min(chips[j],price);entered++;
   }
  }
  for(int i=0;i<n;i++){
   chips[i]-=put[i];
   if(in[i]&&entered>1)value[i]=score(cards[i],7);
  }
  int level=0;
  for(;;){
   int low=10000,k=0,best=-1;
   for(int i=0;i<n;i++)if(put[i]>level){
    low=min(low,put[i]);k++;
    if(in[i])best=max(best,value[i]);
   }
   if(!k)break;
   int pot=(low-level)*k;
   int winners=0;
   for(int i=0;i<n;i++)if(put[i]>=low&&in[i]&&value[i]==best)winners++;
   assert(winners>0);
   for(int j=1,r=0;j<=n;j++){
    int i=(button+j)%n;
    if(put[i]>=low&&in[i]&&value[i]==best){chips[i]+=pot/winners+(r<pot%winners);r++;}
   }
   level=low;
  }
  assert(accumulate(chips.begin(),chips.end(),0)==40*n);
  button=rotateBB?(bb+1)%n:next(chips,button);
  double mean=40+8*live+10*entered+13*(entered>1)+10*(price>4);
  return max(22.,pace*mean*exp(.40*norm(rng)-.08));
 }
 void run(int minutes,int halves,int reserve,bool skilled,int *out){
  int button=pick(n);
  double start=60,finish=0,lastStart=minutes*60-120-reserve;
  double firstCut=60+(lastStart-60-120)/2;
  Row plays{},big{},outOnce{};
  for(int h=0;h<halves;++h){
   double cut=h==halves-1?lastStart:firstCut;
   Row chips{},bust{};
   fill_n(chips.begin(),n,40);
   int count=0;
   double now=start;
   while(now<cut && count_if(chips.begin(),chips.end(),[](int x){return x>0;})>1){
    now+=hand(chips,button,skilled,plays,big);count++;
    for(int i=0;i<n;i++)if(!chips[i]&&!bust[i]){bust[i]=int(now);outOnce[i]=1;}
   }
   for(int i=0;i<n;i++)out[8*h+i]=chips[i]*10;
   out[16+h]=count;
   if(h==0){out[19]=count_if(chips.begin(),chips.begin()+n,[](int x){return x==0;});}
   for(int i=0;i<n;i++)if(bust[i])out[20]=max(out[20],int(now)-bust[i]);
   finish=now+120;start=finish;
  }
  for(int i=0;i<n;i++)if(!outOnce[i]&&!big[i])out[23]++;
  out[22]=count(big.begin(),big.begin()+n,0);out[18]=int(ceil(finish));out[21]=*min_element(plays.begin(),plays.begin()+n);
 }
};
extern "C" void simulate(unsigned long long seed,int rows,int n,int minutes,int halves,int style,double pace,int reserve,int skilled,int *out){
 Model m; m.rng.seed(seed);m.n=n;m.style=style%3;m.rotateBB=style>=3;m.pace=pace;
 for(int r=0;r<rows;r++)m.run(minutes,halves,reserve,skilled,out+24*r);
}
#ifdef TEST
int main(){
 int counts[9]={},c[7];
 for(c[0]=0;c[0]<52;c[0]++)for(c[1]=0;c[1]<c[0];c[1]++)
 for(c[2]=0;c[2]<c[1];c[2]++)for(c[3]=0;c[3]<c[2];c[3]++)
 for(c[4]=0;c[4]<c[3];c[4]++)counts[score(c,5)>>20]++;
 for(int x:counts)cout<<x<<" ";cout<<endl;
 mt19937 g(973);int deck[52];iota(deck,deck+52,0);
 for(int r=0;r<100000;r++){
  shuffle(deck,deck+52,g);int v=0;
  for(int a=0;a<7;a++)for(int b=0;b<a;b++){
   int k=0;for(int i=0;i<7;i++)if(i!=a&&i!=b)c[k++]=deck[i];
   v=max(v,score(c,5));
  }
  assert(v==score(deck,7));
 }
 cout<<"100000 seven-card checks passed"<<endl;
}
#endif
